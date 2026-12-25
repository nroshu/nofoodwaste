// Stands in for the Claude API in tests, so the real SDK is used without a key or any cost.
import { createServer } from 'node:http';
import { readWithPatterns } from '../src/reader.js';
import { createClock } from '../src/clock.js';

const clock = createClock('Asia/Kolkata');
/** Unless a test says otherwise, the stand-in chooses the shortest trip. */
const shortest = ({ options }) => { const km = (o) => (o.km_from_driver_to_pickup ?? 99) + (o.km_from_pickup_to_spot ?? 0); const o = [...options].sort((a, b) => km(a) - km(b))[0]; return { option: o.option, reason: `${o.hunger_spot} with ${o.driver} is the shortest trip.` }; };

/** choose(facts, res) returns { option, reason }, or answers res itself and returns nothing. */
export async function fakeClaude({ now = Date.now, choose = shortest } = {}) {
  const seen = [];
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = JSON.parse(raw);
    seen.push({ url: req.url, beta: req.headers['anthropic-beta'], body });
    const reply = (data) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', stop_sequence: null, content: [{ type: 'text', text: JSON.stringify(data) }], usage: { input_tokens: 1000, output_tokens: 200 } })); };
    if (body.output_config.format.schema.properties.option) { const picked = await choose(JSON.parse(body.messages[0].content), res); return picked && reply(picked); }
    const role = /The sender is a (\w+)/.exec(body.system)[1];
    const text = /<message>\n([\s\S]*)\n<\/message>/.exec(body.messages[0].content)[1];
    if (text.includes('OUTAGE-TEST')) return; // Claude goes silent
    const asked = /asked for: (\w+)\. Details so far/.exec(body.messages[0].content);
    const adding = asked && { asked: asked[1] };
    const count = /what is counted so far: (\{.*\})/.exec(body.messages[0].content);
    const r = readWithPatterns({ role, text, now: now(), clock, adding, counting: count && JSON.parse(count[1]) });
    const iso = (ms) => (ms ? clock.isoLocal(ms) : null);
    if (r.query && role !== 'admin') r.query = { fields: r.query.fields || [], filters: r.query.filters || [], order: r.query.order || 'none', mention: r.query.mention || /\bOPP\d+/.exec(text)?.[0] || null };
    else if (r.query) r.query = { ...r.query, table: r.query.table || 'none', mention: r.query.mention || (!r.query.table || r.query.table === 'distances' || /\b(?:DN|HSP|OPP|TS)\d/.test(r.query.text) ? r.query.text : null) }; // like Claude: only when a record is named
    if (role === 'driver') r.check = { type: 'Not stated', time_cooked: '', held: 'Not stated', covered: 'Not stated', normal: 'Not stated', ...r.check }; else delete r.check;
    if (r.query) { delete r.query.text; delete r.query.single; }
    const fields = { ...r, items: r.items.map((i) => ({ servings: null, ...i })), ready_by: iso(r.ready_by), safe_until: iso(r.safe_until) };
    reply(fields);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => { server.closeAllConnections(); server.close(); } };
}
