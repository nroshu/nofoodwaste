// What happens when Claude stops, or the tokens run out: the app must stay usable.
// A stand-in for the Claude service fails in each way. Everything is made up and nothing is charged.
// Run it with: npm run test:outage
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { initDb } from '../src/db.js';
import { nodeDb, loadSeed } from '../src/node-db.js';
import { createClock } from '../src/clock.js';
import { createReader } from '../src/reader.js';
import { createAgent } from '../src/agent.js';
import { createApp } from '../src/app.js';
import { fakeClaude } from './fake-claude.js';

const config = { ...JSON.parse(readFileSync(new URL('../config.json', import.meta.url))), claude_wait_seconds: 1 };
const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const quiet = { warn() {}, error() {}, log() {} };
const NOON = Date.parse('2026-12-25T14:00:00+05:30');

const refuse = (status, type, message, headers = {}) => (res) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify({ type: 'error', error: { type, message } })); };
const answer = (stop_reason, text) => (res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: config.model, stop_reason, stop_sequence: null, content: [{ type: 'text', text }], usage: { input_tokens: 1000, output_tokens: 200 } })); };
const FAILURES = {
  'credit used up': { fail: refuse(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), log: /credit or spending limit/ },
  'billing problem': { fail: refuse(402, 'billing_error', 'Billing problem.'), log: /credit or spending limit/ },
  'too many requests, told to wait 60 seconds': { fail: refuse(429, 'rate_limit_error', 'Rate limited.', { 'retry-after': '60' }), log: /too many requests/ },
  'key stopped working': { fail: refuse(401, 'authentication_error', 'invalid x-api-key'), log: /key/ },
  'Claude overloaded': { fail: refuse(529, 'overloaded_error', 'Overloaded'), log: /529/ },
  'Claude never answers': { fail: () => {}, log: /did not answer/ },
  'connection drops': { fail: (res) => res.destroy(), log: /could not be reached/ },
  'reply cut off by the token limit': { fail: answer('max_tokens', '{"intent":"req'), log: /max_tokens/ },
  'reply is not readable': { fail: answer('end_turn', 'Sorry, something went wrong'), log: /unreadable/ },
};

async function site(baseURL) {
  const at = { t: NOON }, now = () => at.t, db = nodeDb(':memory:'), clock = createClock('Asia/Kolkata');
  initDb(db, { records: loadSeed('sample'), adminPassword: 'test-admin-1' });
  const reader = createReader({ config, client: new Anthropic({ apiKey: 'not-a-real-key', baseURL }), log: quiet, now });
  const app = createApp({ agent: createAgent({ db, clock, reader, rules: config.rules, now, random: () => 0 }), log: quiet });
  const person = (role) => {
    let cookie = '';
    const call = async (action, data) => {
      const res = await app(new Request(`http://localhost/api/${role}/${action}`, { method: data ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) }));
      cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      const r = { ok: res.ok, ...(await res.json()) };
      assert.ok(r.ok, `${role} ${action} ${data?.text ?? ''}: ${r.error}`);
      return r;
    };
    call.slowest = 0;
    call.say = async (text, photos) => { const s = Date.now(), r = await call('chat', { text, photos }); call.slowest = Math.max(call.slowest, Date.now() - s); return r.text; };
    return call;
  };
  const admin = person('admin'), donor = person('donor'), driver = person('driver');
  await admin('login', { user: 'admin', password: 'test-admin-1' });
  const { id } = await donor('register', { name: 'Outage Test Kitchen', address: 'Jubilee Hills, Hyderabad', pincode: '500033', phone: '9800000000', password: 'test-pass-1' });
  await admin('donor-status', { id, status: 'Approved' });
  await donor('login', { user: id, password: 'test-pass-1' });
  return { at, db, admin, donor, driver };
}

/** One rescue, all by chat, from the request to closing it. */
async function rescue({ admin, donor, driver }) {
  await donor.say('25 kg rice and 10 kg dal');
  assert.match(await donor.say('ready now, safe until 11 pm'), /saved as OPP0001/);
  const latest = async () => (await admin('state')).opportunities[0], o = await latest();
  const v = (await admin('state')).vehicles.find((x) => x.vehicle_number === o.vehicle_number);
  const { code } = await admin('driver-code', { id: v.id });
  await driver('set-password', { vehicle_number: v.vehicle_number, code, password: 'test-pass-1' });
  await driver('login', { user: v.vehicle_number, password: 'test-pass-1' });
  await driver.say('accept');
  await driver.say('collected 24 kg rice, dal same');
  await driver.say('cooked 1 hour ago, held hot, covered, looks and smells normal');
  await driver.say('', [PHOTO]);
  await driver.say('yes');
  assert.equal((await latest()).status, 'In-Progress');
  await driver.say('delivered', [PHOTO]);
  if ((await latest()).status !== 'Delivered') await driver.say('yes');
  assert.equal((await latest()).status, 'Delivered');
  assert.match(await admin.say('which drivers are free'), /TS00ZZ/);
  await admin('close', { id: o.id, people_fed: 30 });
  assert.equal((await latest()).status, 'Closed');
}

async function broken(fail) {
  let calls = 0;
  const server = createServer(async (req, res) => { for await (const c of req) void c; calls++; fail(res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, calls: () => calls, close: () => { server.closeAllConnections(); server.close(); } };
}

for (const [name, { fail, log }] of Object.entries(FAILURES)) {
  test(`${name}: a whole rescue still works by chat`, { timeout: 20e3 }, async (t) => {
    const service = await broken(fail);
    t.after(service.close);
    const w = await site(service.url);
    await rescue(w);
    const slowest = Math.max(w.donor.slowest, w.driver.slowest, w.admin.slowest);
    t.diagnostic(`rescue closed. Slowest reply ${slowest} ms, ${service.calls()} calls to Claude`);
    assert.ok(slowest < 2500, `slowest reply took ${slowest} ms`);
    const { logs, health } = (await w.admin('state')).logs ?? (await w.admin('logs', {}));
    assert.match(logs.find((l) => l.source === 'Claude').message, log);
    assert.ok(!JSON.stringify(logs).includes('not-a-real-key'));
    assert.equal(health.checks.find((c) => c.name === 'Reading messages').ok, false);
  });
}

test('Claude comes back: the app uses it again by itself', { timeout: 20e3 }, async (t) => {
  const good = await fakeClaude({ now: () => NOON });
  let down = true;
  const proxy = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    if (down) return FAILURES['credit used up'].fail(res);
    const r = await fetch(good.url + req.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
    res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(await r.text());
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  t.after(() => { good.close(); proxy.closeAllConnections(); proxy.close(); });
  const w = await site(`http://127.0.0.1:${proxy.address().port}`);
  const modes = () => w.db.prepare('SELECT mode FROM usage ORDER BY id').all().map((u) => u.mode);
  await w.donor.say('help');
  down = false;
  await w.donor.say('help'); // within a minute the app does not ask Claude
  w.at.t += 61e3;
  await w.donor.say('help');
  assert.deepEqual(modes(), ['estimate', 'estimate', 'claude']);
});
