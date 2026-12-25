// Cloudflare AI as the app's AI: what it may change, what it may never change, and what happens when it stops.
// A stand-in plays the model, so nothing is sent anywhere and no free units are used. test/cloudflare-ai.check.js asks the real one.
// Run it with: npm run test:ai
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initDb } from '../src/db.js';
import { nodeDb, loadSeed } from '../src/node-db.js';
import { createClock } from '../src/clock.js';
import { createReader } from '../src/reader.js';
import { createAgent } from '../src/agent.js';
import { createApp } from '../src/app.js';
import { cloudflareAi, unitsToday, numbersIn } from '../src/cloudflare-ai.js';

const base = JSON.parse(readFileSync(new URL('../config.json', import.meta.url)));
const quiet = { warn() {}, error() {}, log() {} };
const NOON = Date.parse('2026-12-25T14:00:00+05:30');
const NOTHING = { items: [], servings: null, ready_by: null, safe_until: null, pickup_location: null, opportunity_id: null, target_id: null, reason: null };

/** answers: { 'part of the message': reply }. A reply is an object, a text, or an error to throw. */
async function site(answers = {}, { wait = 1, units = 9000, choose } = {}) {
  const at = { t: NOON }, now = () => at.t, db = nodeDb(':memory:'), clock = createClock('Asia/Kolkata'), sent = [];
  const config = { ...base, claude_wait_seconds: wait, cloudflare_ai: { ...base.cloudflare_ai, daily_units: units } };
  initDb(db, { records: loadSeed('sample'), adminPassword: 'test-admin-1' });
  const ai = { async run(model, input) {
    sent.push(input);
    const content = input.messages[1].content;
    let a = content.startsWith('{') ? (choose ?? ((f) => ({ reason: `${f.options[0].hunger_spot} with ${f.options[0].driver} is close.`, option: f.options[0].option })))(JSON.parse(content)) : answers[Object.keys(answers).find((k) => content.includes(k))];
    if (typeof a === 'function') a = a();
    if (a instanceof Error || a instanceof Promise) { a = await a; throw a; }
    assert.ok(a, `The stand-in has no answer for: ${content.slice(-120)}`);
    return { choices: [{ finish_reason: 'stop', message: { content: typeof a === 'string' ? a : JSON.stringify(a) } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } };
  } };
  const reader = createReader({ config, cloudflare: cloudflareAi(ai, config.cloudflare_ai, () => unitsToday(db, now())), log: quiet, now });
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
    call.say = async (text) => (await call('chat', { text })).text;
    return call;
  };
  const admin = person('admin'), donor = person('donor'), driver = person('driver');
  await admin('login', { user: 'admin', password: 'test-admin-1' });
  const { id } = await donor('register', { name: 'AI Test Kitchen', address: 'Jubilee Hills, Hyderabad', pincode: '500033', phone: '9800000000', password: 'test-pass-1' });
  await admin('donor-status', { id, status: 'Approved' });
  await donor('login', { user: id, password: 'test-pass-1' });
  const latest = async () => (await admin('state')).opportunities[0];
  const drive = async () => {
    const o = await latest(), v = (await admin('state')).vehicles.find((x) => x.vehicle_number === o.vehicle_number);
    const { code } = await admin('driver-code', { id: v.id });
    await driver('set-password', { vehicle_number: v.vehicle_number, code, password: 'test-pass-1' });
    await driver('login', { user: v.vehicle_number, password: 'test-pass-1' });
  };
  return { id, at, db, admin, donor, driver, latest, drive, sent, reader, asked: () => sent.filter((x) => !x.messages[1].content.startsWith('{')).length };
}
const reading = (s) => (text, role = 'donor', more = {}) => s.reader.read({ role, text, now: NOON, context: '', ...more });
const time = (h) => Date.parse(`2026-12-25T${h}:00+05:30`);

test('loose wording the patterns miss is read by Cloudflare AI, and the rest of the rescue goes on', async () => {
  const s = await site({ '25 kilos': { ...NOTHING, intent: 'request', items: [{ food_item: 'Rice', quantity: 25, unit: 'KG', servings: null }], ready_by: '2026-12-25T14:00', safe_until: '2026-12-25T18:00' } });
  assert.match(await s.donor.say("we've got around 25 kilos of rice left from the wedding, fine till 6 this evening, come anytime"), /saved as OPP0001/);
  const o = await s.latest();
  assert.deepEqual([o.safe_until, o.spot_by, o.driver_by], [time('18:00'), 'Cloudflare AI', 'Cloudflare AI']);
  assert.ok(s.db.prepare("SELECT 1 FROM usage WHERE mode='cloudflare' AND persona='donor'").get());
});

test('messages the patterns are sure of use no units', async () => {
  const s = await site();
  await s.donor.say('25 kg rice and 10 kg dal');
  await s.donor.say('ready now, safe until 11 pm');
  await s.donor.say('hello');
  await s.admin.say('show all donors');
  assert.deepEqual(s.sent.map((x) => x.messages[1].content).filter((x) => !x.startsWith('{')), []);
  assert.equal((await s.latest()).id, 'OPP0001');
});

test('an amount or time that is not in the message is never used', async () => {
  const made = { ...NOTHING, intent: 'request', items: [{ food_item: 'Rice', quantity: 30, unit: 'KG', servings: 90 }], servings: 120, ready_by: '2026-12-25T06:00', safe_until: '2026-12-25T21:00' };
  const read = reading(await site({ 'heaps of rice': made, 'eat it by 6': { ...made, items: [], safe_until: '2026-12-25T18:00' }, 'by 9 tonight': { ...made, items: [], ready_by: '2026-12-25T21:00' }, 'within 4 hours': { ...made, items: [], safe_until: '2026-12-25T18:00' } }));
  assert.deepEqual((await read('heaps of rice here')).parsed.items, []);
  const six = (await read('people should eat it by 6')).parsed;
  assert.deepEqual([six.ready_by, six.safe_until, six.servings], [null, null, null], '6 could be morning or evening');
  const nine = (await read('must be eaten by 9 tonight')).parsed;
  assert.deepEqual([nine.ready_by, nine.safe_until], [null, time('21:00')], 'one time cannot be both');
  assert.equal((await read('finish it within 4 hours')).parsed.safe_until, time('18:00'));
});

test('the driver\'s food check: a doubtful word is never read as "yes"', async () => {
  const check = (c) => ({ ...NOTHING, intent: 'pickup', check: { type: 'Cooked', time_cooked: '1 hour ago', held: 'Hot', covered: 'Yes', normal: 'Yes', ...c } });
  const read = reading(await site({ 'smells a bit odd': check(), 'steaming': check(), 'top of it is foil': check() }));
  const odd = (await read('it smells a bit odd to me', 'driver')).parsed.check;
  assert.deepEqual(odd, {}, 'the driver is asked instead');
  assert.deepEqual((await read('still steaming', 'driver')).parsed.check, { held: 'Hot' }, 'only what the message talks about');
  assert.equal((await read('on top of it is foil', 'driver')).parsed.check.covered, 'Yes');
});

test('it cannot confirm, approve or accept anything by itself', async () => {
  const s = await site({ 'fine by me': { ...NOTHING, intent: 'yes' }, 'reaching in a while': { ...NOTHING, intent: 'deliver', check: {} }, 'cannot take this one': { ...NOTHING, intent: 'ack', check: {} }, 'let everybody in': { ...NOTHING, intent: 'approve', target_id: 'DN4', opportunity_id: 'OPP0001' } });
  const read = reading(s);
  assert.notEqual((await read('that seems fine by me i guess')).parsed.intent, 'yes');
  assert.equal((await read('reaching in a while, will hand it over', 'driver')).parsed.intent, 'status');
  assert.notEqual((await read('sorry cannot take this one', 'driver')).parsed.intent, 'ack');
  const before = JSON.stringify((await s.admin('state')).donors);
  const p = (await read('let everybody in please', 'admin')).parsed;
  assert.deepEqual([p.target_id, p.opportunity_id], [null, null], 'record numbers must be in the message');
  await s.admin.say('let everybody in please');
  assert.equal(JSON.stringify((await s.admin('state')).donors), before);
});

test('a badly formed reply is cleaned or ignored, never guessed at', async () => {
  const read = reading(await site({ 'case one': '```json\n{"intent":"where","items":[{"food_item":"Rice"}],"query":"none"}\n```', 'case two': '{"intent":"launch"}', 'case three': 'Sure! Here you go', 'case four': '{"intent":"where","items":' }));
  const one = await read('case one please');
  assert.deepEqual([one.parsed.intent, one.parsed.items, one.parsed.query.fields], ['where', [], []]);
  for (const t of ['case two please', 'case three please', 'case four please']) {
    const r = await read(t);
    assert.match(r.problem, /Cloudflare AI could not read a message/);
    assert.equal(r.parsed.intent, 'other');
    assert.equal(r.usage.mode, 'cloudflare', 'the units it used are still counted');
  }
});

const FAILURES = {
  'free units used up': { fail: () => new Error('3036: You have used up your daily free allocation of 10,000 neurons.'), log: /free units for today are used up/ },
  'too busy': { fail: () => new Error('3040: Capacity temporarily exceeded, please try again.'), log: /too busy/ },
  'model withdrawn': { fail: () => new Error('5028: @cf/x was deprecated on 2027-01-01.'), log: /not available to this account/ },
  'no connection': { fail: () => new Error('Network connection lost.'), log: /could not be reached/ },
  'never answers': { fail: () => new Promise(() => {}), log: /did not answer in time/ },
};
for (const [name, { fail, log }] of Object.entries(FAILURES)) {
  test(`${name}: the patterns and the fixed rules take over at once`, async () => {
    const s = await site({ 'mumble': fail }, { choose: fail });
    await s.donor.say('mumble mumble');
    await s.donor.say('25 kg rice and 10 kg dal');
    assert.match(await s.donor.say('ready now, safe until 11 pm'), /saved as OPP0001/);
    const o = await s.latest(), st = await s.admin('logs', {});
    assert.deepEqual([o.spot_by, o.driver_by], ['Fixed rules', 'Fixed rules']);
    assert.ok(st.logs.some((l) => l.source === 'Cloudflare AI' && log.test(l.message)));
    assert.match(st.health.checks.find((c) => c.name === 'Reading messages').text, /Cloudflare AI failed at times/);
  });
}

test('with the free units used up it waits until they start again, at most an hour', async () => {
  let down = true;
  const s = await site({ mumble: () => (down ? new Error('3036: You have used up your daily free allocation') : { ...NOTHING, intent: 'where' }) });
  await s.donor.say('mumble one'); assert.equal(s.asked(), 1);
  down = false;
  s.at.t += 5 * 60e3; await s.donor.say('mumble two'); assert.equal(s.asked(), 1);
  s.at.t += 56 * 60e3; await s.donor.say('mumble three'); assert.equal(s.asked(), 2);
});

test('the app stops itself before the free units run out, and starts again the next day', async () => {
  const s = await site({ mumble: { ...NOTHING, intent: 'where' } }, { units: 20 }); // one reply here is about 12 units
  for (const n of [1, 2, 3, 4]) await s.donor.say(`mumble ${n}`);
  assert.equal(s.asked(), 2);
  assert.ok(Math.abs(unitsToday(s.db, s.at.t) - 23.6) < 1, String(unitsToday(s.db, s.at.t)));
  s.at.t = Date.parse('2026-12-26T00:01:00Z');
  await s.donor('login', { user: s.id, password: 'test-pass-1' });
  await s.donor.say('mumble 5');
  assert.equal(s.asked(), 3);
});

test('for the choice it gets no names, addresses or phone numbers, and a pick that is not on the list is refused', async () => {
  const s = await site({}, { choose: () => ({ reason: 'Best place.', option: 'HSP99 V99' }) });
  await s.donor.say('25 kg rice and 10 kg dal');
  await s.donor.say('ready now, safe until 11 pm');
  const o = await s.latest(), st = await s.admin('state');
  assert.equal(o.spot_by, 'Fixed rules');
  const sent = JSON.stringify(s.sent);
  for (const x of [...st.vehicles.map((v) => v.driver), ...st.vehicles.map((v) => v.phone), ...st.spots.map((x) => x.name), 'AI Test Kitchen', 'Jubilee Hills']) if (x) assert.ok(!sent.includes(x), x);
});

test('a Claude key comes first', () => {
  const r = createReader({ config: base, client: {}, cloudflare: () => {}, log: quiet });
  assert.deepEqual([r.mode, r.name], ['claude', 'Claude']);
});

test('numbers written as words count as stated', () => {
  for (const [text, n] of [['twenty five kilos', 25], ['sixty idlis', 60], ['eighteen', 18], ['a hundred and twenty plates', 120], ['two dozen eggs', 24], ['two and a half kilos', 2.5], ['half a kilo', 0.5], ['a couple of trays', 2], ['1,200 plates', 1200], ['one hundred', 100], ['12.5 kg', 12.5]]) assert.ok(numbersIn(text).has(n), `${text}: ${[...numbersIn(text)]}`);
  assert.ok(!numbersIn('ten plates and five boxes').has(15));
  assert.ok(!numbersIn('lots of rice').size);
});

test('one slow answer gets a second try, and "come anytime" means the food is ready now', async () => {
  let n = 0;
  const s = await site({ 'come anytime': () => (n++ ? { ...NOTHING, intent: 'request', items: [{ food_item: 'Rice', quantity: 25, unit: 'KG', servings: null }] } : new Promise(() => {})) });
  const { parsed, problem } = await reading(s)('twenty five kilos of rice, come anytime');
  assert.deepEqual([problem, parsed.items[0].quantity, parsed.ready_by, s.asked()], [undefined, 25, NOON, 2]);
});

test('a food check the patterns only half understand goes to the AI, and "Not stated" is not an answer', async () => {
  const s = await site({ 'lid is on': { ...NOTHING, intent: 'pickup', check: { type: 'Not stated', time_cooked: 'Not stated', held: 'Not stated', covered: 'Yes', normal: 'No' } } });
  const { parsed } = await reading(s)('lid is on but smells a bit off', 'driver');
  assert.deepEqual(parsed.check, { covered: 'Yes', normal: 'No' });
});
